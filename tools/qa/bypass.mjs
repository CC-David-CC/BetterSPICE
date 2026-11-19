// Bypass a part (0.9.0): Inspector toggle, menu, command and hotkey, undo, multi-selection, save and reopen, exports,
// readouts, and the live numbers against the hand calculation, on examples/basics/voltage-divider.bsc
// (V1 10 V, R1 10k on top, R2 10k and RL 10k in parallel below: VOUT = 3.333 V; RL open: 5 V; R1 short: 10 V).
//   node tools/qa/bypass.mjs --url http://localhost:4397/ [--shots <folder>]
import { launch, sleep, opt, root } from './lib.mjs';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const SHOTS = opt('--shots', path.join(root, 'target', 'qa', 'bypass'));
mkdirSync(SHOTS, { recursive: true });
const { browser, page, boot, ev, takeErrors } = await launch({ width: 1500, height: 950 });
let bad = 0;
const ok = (cond, what, got) => { console.log(`${cond ? 'PASS' : 'FAIL'} ${what}${got !== undefined ? ` (${typeof got === 'string' ? got : JSON.stringify(got)})` : ''}`); if (!cond) bad++; };
const part = id => ev(i => { const p = window.__bsState.C.doc.peek().parts.find(q => q.id === i); return p ? p.bypass ?? null : 'missing'; }, id);
const vout = async () => { await sleep(900); return ev(() => { const S = window.__bsState.S, f = S.readoutFrame.peek(); const p = window.__bsState.C.doc.peek().probes.find(q => q.label === "V out"); return f && p ? S.probeValue(p, f) : NaN; }); };
const shot = async name => { const p = path.join(SHOTS, name + '.png'); await page.screenshot({ path: p }); return p; };

await boot('', opt('--url', 'http://localhost:4397/'));
const doc = JSON.parse(readFileSync(path.join(root, 'examples/basics/voltage-divider.bsc'), 'utf8'));
await ev(d => window.__bsState.C.openDoc(d), doc);
await sleep(400);
await ev(() => { window.__bsState.S.play(); });
const v0 = await vout();
ok(Math.abs(v0 - 10 / 3) < 1e-3, 'VOUT with every part in: 10 V x 5k / 15k = 3.333 V', v0);

// 1. Inspector: RL open
await ev(() => window.__bs.select(['RL']));
await sleep(200);
const btns = await ev(() => [...document.querySelectorAll('.insp-bypass [data-bypass]')].map(b => ({ m: b.dataset.bypass, on: b.getAttribute('aria-pressed'), dis: b.disabled, text: b.textContent })));
ok(btns.length === 3 && btns[0].on === 'true' && btns.map(b => b.text).join('|') === 'In circuit|Bypassed: open|Bypassed: short', 'Inspector shows In circuit / Bypassed: open / Bypassed: short, In circuit pressed', btns);
await ev(() => document.querySelector('.insp-bypass [data-bypass="open"]').click());
await sleep(200);
ok(await part('RL') === 'open', 'Inspector: RL is bypassed (open)');
const v1 = await vout();
ok(Math.abs(v1 - 5) < 1e-3, 'live VOUT with RL open: 10 V x 10k / 20k = 5 V', v1);
const read = await ev(() => document.querySelector('[data-bypass-read]')?.textContent ?? '');
ok(/Not simulated/.test(read), 'Inspector live values say Not simulated', read);
await shot('rl-open-dark');

// measurements row and the probe on RL
const mrow = await ev(() => [...document.querySelectorAll('.mrow2')].find(r => r.querySelector('.m-id')?.textContent === 'RL')?.textContent ?? '');
ok(/bypassed · open/.test(mrow), 'Measurements row of RL says bypassed · open', mrow);
const iload = await ev(() => { const S = window.__bsState.S, f = S.readoutFrame.peek(); const p = window.__bsState.C.doc.peek().probes.find(q => q.label === "I load"); return S.probeValue(p, f); });
ok(Number.isNaN(iload), 'the current probe of RL reads no number', iload);

// 2. undo, redo
await ev(() => window.__bs.run('edit.undo')); await sleep(150);
ok(await part('RL') === null, 'Undo puts RL back');
await ev(() => window.__bs.run('edit.redo')); await sleep(150);
ok(await part('RL') === 'open', 'Redo bypasses it again');

// 3. short on R1 (two pins): VOUT = 10 V (RL open, R2 alone below, R1 a wire)
await ev(() => window.__bs.select(['R1'])); await sleep(150);
await ev(() => document.querySelector('.insp-bypass [data-bypass="short"]').click()); await sleep(150);
ok(await part('R1') === 'short', 'Inspector: R1 bypassed (short)');
const v2 = await vout();
ok(Math.abs(v2 - 10) < 1e-3, 'live VOUT with R1 short: 10 V', v2);
await shot('r1-short-rl-open-dark');

// 4. multi-selection, the command and one undo step for all
await ev(() => window.__bs.run('edit.undo')); await ev(() => window.__bs.run('edit.undo')); await sleep(150);
await ev(() => window.__bs.select(['R1', 'R2'])); await sleep(100);
const n0 = await ev(() => window.__bsState.C.undoDepth?.() ?? null);
await ev(() => window.__bs.run('part.bypass')); await sleep(150);
ok(await part('R1') === 'open' && await part('R2') === 'open', 'Ctrl+Shift+X command: R1 and R2 both open');
await ev(() => window.__bs.run('edit.undo')); await sleep(150);
ok(await part('R1') === null && await part('R2') === null, 'one Undo puts both back (one undo step)', n0);
await ev(() => window.__bs.run('part.bypass')); await sleep(100);
await ev(() => window.__bs.run('part.bypass')); await sleep(100);
ok(await part('R1') === null && await part('R2') === null, 'the command again puts both back');

// the hotkey on the canvas
await ev(() => window.__bs.select(['RL'])); await sleep(100);
const cv = await ev(() => { const r = window.__bsEditor.canvas.getBoundingClientRect(); return [r.left + 30, r.top + r.height - 30]; });
await page.mouse.move(cv[0], cv[1]);
await ev(() => window.__bsEditor.canvas.focus());
await page.keyboard.down('Control'); await page.keyboard.down('Shift'); await page.keyboard.press('KeyX'); await page.keyboard.up('Shift'); await page.keyboard.up('Control');
await sleep(200);
ok(await part('RL') === 'open', 'Ctrl+Shift+X on the canvas bypasses RL');

// a part with three pins: no short
await ev(() => window.__bsState.C.applyOps([{ op: 'add', part: { id: 'Q9', type: 'npn', at: [30, 4] } }]));
await ev(() => window.__bs.select(['Q9'])); await sleep(150);
const qb = await ev(() => document.querySelector('.insp-bypass [data-bypass="short"]')?.disabled);
ok(qb === true, 'Bypassed: short is disabled for a three-pin part');
const err = await ev(() => { try { window.__bsState.C.applyOps([{ op: 'bypass', ids: ['Q9'], mode: 'short' }]); } catch (e) { return String(e); } return window.__bsState.C.doc.peek().parts.find(p => p.id === 'Q9').bypass ?? 'none'; });
ok(err === 'none', 'the bypass op refuses a short on a three-pin part', err);
await ev(() => window.__bsState.C.applyOps([{ op: 'del', ids: ['Q9'] }]));

// 5. right-click menu
const pin = await ev(() => { const d = window.__bsState.C.doc.peek(); const p = d.parts.find(q => q.id === 'R2'); const e = window.__bsEditor; const [x, y] = [(p.pins[0][0] + p.pins[1][0]) / 2, (p.pins[0][1] + p.pins[1][1]) / 2]; const r = e.canvas.getBoundingClientRect(); return [r.left + x * 20 * e.scale + e.ox, r.top + y * 20 * e.scale + e.oy]; });
if (pin) {
  await page.mouse.click(pin[0], pin[1], { button: 'right' }); await sleep(250);
  const items = await ev(() => [...document.querySelectorAll('.bs-menu button')].map(b => b.textContent));
  ok(items.some(t => /Bypass \(open\)/.test(t)) && items.some(t => /Bypass \(short\)/.test(t)), 'the part menu offers Bypass (open) and Bypass (short)', items.filter(t => /Bypass|back/.test(t)));
  await shot('menu-r2');
  await page.keyboard.press('Escape');
} else ok(false, 'the part menu could not be opened (no toScreen)');

// 6. save and reopen
const json = await ev(() => window.__bsState.C.serialize());
ok(/"bypass": ?"open"/.test(json), 'the saved file holds "bypass": "open"');
await ev(j => window.__bsState.C.openDoc(JSON.parse(j)), json); await sleep(300);
ok(await part('RL') === 'open', 'reopened: RL is still bypassed (open)');

// 7. exports: the image (SVG) shows the tag, the SPICE netlist leaves RL out
const svg = await ev(() => window.__bsState.exportSvg());
ok(/>OPEN</.test(svg) && /bypassed/.test(svg), 'the exported SVG shows the OPEN tag and "bypassed"');
await ev(() => { window.__blobs = []; const o = URL.createObjectURL.bind(URL); URL.createObjectURL = b => { b.text().then(t => window.__blobs.push(t)); return o(b); }; HTMLAnchorElement.prototype.click = function () {}; });
await ev(() => window.__bs.run('file.exportNetlist')); await sleep(1500);
const net = await ev(() => window.__blobs[0] ?? '');
ok(/\* RL bypassed \(open: left out\)/.test(net) && !/^RL /m.test(net), 'the SPICE netlist leaves RL out with a comment', net.split('\n').filter(l => /RL|bypass/.test(l)).join(' / '));

// 8. every theme: a screenshot, and the tag text contrast
for (let k = 0; k < 5; k++) {
  const th = await ev(() => document.documentElement.dataset.theme ?? document.documentElement.dataset.ground ?? '?');
  const c = await ev(() => { const cs = getComputedStyle(window.__bsEditor.host ?? document.documentElement); const m = cs.getPropertyValue('--muted').trim(); return m; });
  const ratio = await ev(async m => { const d = await import('/src/editor/diagtag.ts'); return d.whiteContrast(d.noteTagFill(m)); }, c);
  ok(ratio >= 4.5, `theme ${th}: OPEN tag text contrast ${ratio?.toFixed?.(2)} : 1`);
  await ev(() => window.__bs.select([]));
  await shot('theme-' + k + '-' + th);
  await ev(() => window.__bs.run('view.theme')); await sleep(400);
}

const errs = takeErrors();
ok(errs.length === 0, 'no page errors', errs.slice(0, 3));
console.log(bad ? `${bad} FAILED` : 'ALL PASS', '· shots in', SHOTS);
await browser.close();
process.exit(bad ? 1 : 0);
