// QA sweep: clicks every menu entry and every toolbar button on a fresh page and records what visibly happened.
//   node tools/qa/menus.mjs [--url http://localhost:4390/] [--only File]
// Writes target/qa/menus.json and a screenshot per entry that did nothing visible or raised an error.
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { launch, sleep, writeJson, uiState, opt, OUT } from './lib.mjs';

const only = opt('--only');
const { browser, page, boot, takeErrors, shot } = await launch();
const dl = path.join(OUT, 'downloads');
mkdirSync(dl, { recursive: true });
const cdp = await page.createCDPSession();
await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl, eventsEnabled: true });
let downloads = [];
cdp.on('Browser.downloadWillBegin', e => downloads.push(e.suggestedFilename));
browser.on('targetcreated', async t => { if (t.type() === 'page') { downloads.push('popup ' + t.url().slice(0, 60)); try { const p = await t.page(); if (p && p !== page) await p.close(); } catch { /* gone */ } } });

await boot();
const menus = await page.evaluate(() => [...document.querySelectorAll('[data-menu]')].map(b => b.getAttribute('data-menu')));
console.log('menus:', menus.join(', '));

const snap = () => page.evaluate(() => ({
  text: (() => { let t = document.body.innerText; for (const el of document.querySelectorAll('.status, .tool .read, .measure, [class*="meas"]')) t = t.split(el.innerText).join(''); return t.length + ':' + [...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0); })(),
  tool: JSON.stringify([!!window.__bsEditor?.preview, !!window.__bsEditor?.wireStart, window.__bsEditor?.drag?.kind ?? null]),
  view: JSON.stringify([window.__bsEditor?.ox | 0, window.__bsEditor?.oy | 0, window.__bsEditor?.scale]),
  sel: JSON.stringify(window.__bsState.C.selection?.peek?.() ?? null),
  hist: window.__bsState.C.canUndo?.peek?.() ?? null,
  theme: document.documentElement.className + document.documentElement.dataset.theme,
  running: window.__bsState.S.running?.peek?.() ?? null,
  t: window.__bsState.S.time?.peek?.() ?? null,
  ui: JSON.stringify(window.__bs?.uiState?.() ?? null),
}));

async function itemsOf(menu) {
  await page.click(`[data-menu="${menu}"]`);
  await sleep(150);
  const items = await page.evaluate(() => [...document.querySelectorAll('[role="menu"] [data-cmd]')].map(b => ({ cmd: b.getAttribute('data-cmd'), label: b.textContent.trim(), disabled: b.disabled })));
  await page.keyboard.press('Escape');
  return items;
}

const results = [];
async function tryOne(kind, menu, item, act) {
  await boot();
  await page.evaluate(sel => { window.__bsState.S.pause(); if (sel) window.__bsState.C.select(sel); }, item.select ?? null);
  await sleep(200);
  takeErrors(); downloads = [];
  const s0 = await uiState(page), n0 = await snap();
  const chooser = page.waitForFileChooser({ timeout: 1200 }).then(fc => { fc.cancel().catch(() => {}); return true; }).catch(() => false);
  let err = null;
  try { await act(); } catch (e) { err = String(e.message || e); }
  await sleep(900);
  const s1 = await uiState(page), n1 = await snap();
  const fileChooser = await chooser;
  const errors = takeErrors();
  const effects = [];
  if (s1.dlg.join() !== s0.dlg.join()) effects.push('dialog: ' + s1.dlg.join(' | '));
  if (s1.mode !== s0.mode) effects.push('mode ' + s0.mode + '→' + s1.mode);
  if (s1.parts !== s0.parts || s1.wires !== s0.wires) effects.push(`doc ${s0.parts}p/${s0.wires}w→${s1.parts}p/${s1.wires}w`);
  if (s1.name !== s0.name) effects.push('doc name→' + s1.name);
  if (n1.tool !== n0.tool) effects.push('tool→' + n1.tool);
  if (n1.view !== n0.view) effects.push('view changed');
  if (n1.sel !== n0.sel) effects.push('selection');
  if (n1.theme !== n0.theme) effects.push('theme');
  if (n1.running !== n0.running) effects.push('running→' + n1.running);
  if (n1.t !== n0.t && !n1.running) effects.push('t→' + n1.t);
  if (n1.ui !== n0.ui) { const a = JSON.parse(n0.ui || 'null') || {}, b = JSON.parse(n1.ui || 'null') || {}; for (const k of Object.keys(b)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) effects.push(`${k}→${JSON.stringify(b[k]).slice(0, 60)}`); }
  if (fileChooser) effects.push('file chooser');
  if (downloads.length) effects.push('download: ' + downloads.join(', '));
  if (!effects.length && n1.text !== n0.text) effects.push('page text changed');
  const r = { kind, menu, ...item, effects, errors, err };
  if (!effects.length || errors.length || err) r.shot = await shot(`menu-${(item.cmd || item.label).replace(/[^\w.-]+/g, '_')}`);
  results.push(r);
  console.log(`${errors.length || err ? 'ERR ' : effects.length ? 'ok  ' : 'NONE'} ${menu} / ${item.label} [${item.cmd}]  ${effects.join('; ')}  ${[err, ...errors].filter(Boolean).join(' || ').slice(0, 300)}`);
}

for (const menu of menus) {
  if (only && menu !== only) continue;
  await boot();
  const items = await itemsOf(menu);
  for (const it of items) {
    if (it.disabled) { results.push({ kind: 'menu', menu, ...it, effects: ['disabled'] }); console.log(`dis  ${menu} / ${it.label}`); continue; }
    await tryOne('menu', menu, it, async () => {
      await page.click(`[data-menu="${menu}"]`); await sleep(120);
      await page.click(`[role="menu"] [data-cmd="${it.cmd}"]`);
    });
  }
}

// Edit menu again with a part selected (most entries need a selection)
if (!only || only === 'Edit+sel') {
  await boot();
  await page.evaluate(() => window.__bsState.C.select(['RL']));
  await sleep(100);
  const items = await itemsOf('Edit');
  for (const it of items) {
    await tryOne('menu', 'Edit (RL selected)', { ...it, select: ['RL'] }, async () => {
      await page.click('[data-menu="Edit"]'); await sleep(120);
      const dis = await page.$eval(`[role="menu"] [data-cmd="${it.cmd}"]`, b => b.disabled);
      if (dis) throw new Error('still disabled with RL selected');
      await page.click(`[role="menu"] [data-cmd="${it.cmd}"]`);
    });
  }
}

if (!only || only === 'toolbar') {
  await boot();
  const tbs = await page.evaluate(() => [...document.querySelectorAll('.tool button')].map((b, i) => ({ i, label: b.getAttribute('aria-label') || b.title || b.textContent.trim(), disabled: b.disabled })));
  for (const tb of tbs) {
    if (tb.disabled) { results.push({ kind: 'toolbar', menu: 'toolbar', label: tb.label, effects: ['disabled'] }); continue; }
    await tryOne('toolbar', 'toolbar', { label: tb.label, cmd: 'tb' + tb.i }, async () => {
      const h = (await page.$$('.tool button'))[tb.i];
      await h.click();
    });
  }
}

const p = writeJson('menus', results);
const none = results.filter(r => !r.effects.length), bad = results.filter(r => (r.errors && r.errors.length) || r.err);
console.log(`\n${results.length} entries, ${none.length} with no visible effect, ${bad.length} with errors → ${p}`);
await browser.close();
