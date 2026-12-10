// A voltage probe with its automatic name follows its net's name: placed on an unnamed net it reads "V R1 pin 2"; a
// net label placed there makes it "V OUT", renaming the label "V VOUT", deleting it puts the automatic net name back.
// A name the user gave (probe.name) stays as it is; Undo brings the earlier name back.
// Usage: start the UI (`cd ui && npx vite build && npx vite preview --port 4390`, or a dev server with --url), then
// node tools/qa/probe-follows-net.mjs
import fs from 'node:fs';
import path from 'node:path';
import { launch, sleep, root, OUT } from './lib.mjs';

const { browser, page, boot, ev, takeErrors } = await launch({ width: 1600, height: 1000 });
await boot();
let pass = 0, fail = 0;
const check = (ok, what, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${extra ? '  — ' + extra : ''}`); };
const d = JSON.parse(fs.readFileSync(path.join(root, 'examples/basics/rc-charge.bsc'), 'utf8'));
d.probes = [];
d.labels = [];
await ev(async json => { const { C } = window.__bsState; C.openDoc(json, 'x.bsc'); await new Promise(r => setTimeout(r, 600)); window.__bsEditor.fit(false); }, JSON.stringify(d));
await sleep(600);
const scr = (gx, gy) => ev(([gx, gy]) => { const e = window.__bsEditor, c = e.canvas.getBoundingClientRect(); return [c.left + e.ox + gx * 20 * e.scale, c.top + e.oy + gy * 20 * e.scale]; }, [gx, gy]);
const probes = () => ev(() => window.__bsState.C.doc.peek().probes.map(p => ({ label: p.label, name: p.name ?? null, at: p.at })));
const ops = (o, summary) => ev(([o, s]) => window.__bsState.C.applyOps(o, 'user', { summary: s }), [o, summary]);

// the probe tool on a wire end probes that net, named after it
await ev(() => window.__bsState.C.setTool('probe'));
const [mx, my] = await scr(13, 2);
await page.mouse.click(mx, my); await sleep(400);
await ev(() => window.__bsState.C.setTool('select'));
let [p] = await probes();
check(!!p && /^V /.test(p.label) && !/OUT/.test(p.label), 'a probe on an unnamed net takes the net\'s automatic name', JSON.stringify(p));
const at = p.at, first = p.label;

await ops([{ op: 'label', name: 'OUT', at }], 'label OUT');
await sleep(300);
[p] = await probes();
check(p.label === 'V OUT', 'a label placed on the net renames the probe', p.label);

await ops([{ op: 'del', ids: [`l:OUT@${at[0]},${at[1]}`] }, { op: 'label', name: 'VOUT', at }], 'rename OUT to VOUT');
await sleep(300);
[p] = await probes();
check(p.label === 'V VOUT', 'renaming the label renames the probe', p.label);
await page.screenshot({ path: path.join(OUT, 'probe-follows-net.png') });

await ev(() => window.__bsState.C.undo()); await sleep(300);
[p] = await probes();
check(p.label === 'V OUT', 'Undo brings the earlier name back', p.label);
await ev(() => window.__bsState.C.redo()); await sleep(300);

await ops([{ op: 'del', ids: [`l:VOUT@${at[0]},${at[1]}`] }], 'delete VOUT');
await sleep(300);
[p] = await probes();
check(p.label === first, 'deleting the label puts the automatic net name back', p.label);

// a user's own name stays; the automatic name underneath still follows
await ops([{ op: 'set', id: 'p:' + first, key: 'name', value: 'Cap voltage' }], 'name it');
await ops([{ op: 'label', name: 'CAP', at }], 'label CAP');
await sleep(300);
[p] = await probes();
check(p.name === 'Cap voltage' && p.label === 'V CAP', 'a probe the user named keeps that name', JSON.stringify(p));

// a name that is not the automatic one (given by a calculator or an agent) stays
await ops([{ op: 'probe', probe: { label: 'V sense', kind: 'v', at } }], 'probe V sense');
await ops([{ op: 'del', ids: [`l:CAP@${at[0]},${at[1]}`] }, { op: 'label', name: 'CAP2', at }], 'rename CAP to CAP2');
await sleep(300);
const all = await probes();
check(all.some(q => q.label === 'V sense') && all.some(q => q.label === 'V CAP2'), 'a probe with a name of its own is left alone', JSON.stringify(all.map(q => q.label)));

const errs = takeErrors(); if (errs.length) { console.log(errs.join('\n')); fail++; }
console.log(`\n${pass}/${pass + fail} pass`);
await browser.close();
process.exit(fail ? 1 : 0);
