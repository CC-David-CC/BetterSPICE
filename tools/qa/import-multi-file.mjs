// I3 (8 Dec 2026): File > Import in the web build takes several files picked together: top.asc + myamp.asy + mymodels.lib.
// Alone, top.asc leaves X1 out and warns "not next to it"; with its neighbours picked it gives 3 parts and no errors.
// Needs a dev server or preview of ui/ (default http://localhost:4390/, or --url) and the test folder: --dir <folder with the three files>.
// SHOT=<folder> saves screenshots of the dialog.
import path from 'node:path';
import { start, sleep } from './bi-lib.mjs';
import { opt } from './lib.mjs';
const dir = opt('--dir', process.env.I3_DIR ?? 'D:/BetterSPICE-temp/ltasc-repro/proj');
const shotDir = process.env.SHOT;
const B = await start(); const { page } = B; let fail = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fail++; };
const f = n => path.join(dir, n);
const shot = async n => { if (shotDir) await page.screenshot({ path: path.join(shotDir, n + '.png') }); };

// File > Import opens the browser's file picker; puppeteer answers it like the user would (the chooser of the real input)
async function openPicker() {
  const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 15000 }), B.ev(() => { window.__bs.run('file.import'); })]);
  return chooser;
}
async function importWith(files) {
  const chooser = await openPicker();
  await chooser.accept(files.map(f));
  await sleep(2500);
  return B.ev(() => {
    const d = window.__bsState.C.doc.peek();
    return { parts: (d.parts ?? []).filter(p => !p.id.startsWith('#')).length, ids: (d.parts ?? []).map(p => p.id), text: document.body.innerText };
  });
}

// 1. the file picker allows several files and says what to pick
const ch = await openPicker();
ok(ch.isMultiple(), 'the Import file picker takes several files');
ok(await B.ev(() => /together with its \.asy and \.lib files, or a \.zip/.test(document.body.innerText)), 'one line says to pick the schematic together with its .asy and .lib files, or a .zip');
await shot('pick-hint');
await ch.cancel();
await sleep(500);

// 2. before: the schematic alone
const alone = await importWith(['top.asc']);
ok(/not next to it|E_IMPORT_MISSING|left out/i.test(alone.text), 'top.asc alone: X1 left out / "not next to it" is reported');
ok(!alone.ids.includes('X1'), 'top.asc alone: no X1 (' + alone.ids.join(',') + ')');
await shot('alone');
await B.ev(() => { document.querySelector('.dlg .dlg-f button')?.click(); });

// 3. after: all three, in a scrambled order
const all = await importWith(['mymodels.lib', 'top.asc', 'myamp.asy']);
ok(all.parts === 3 && all.ids.includes('X1'), 'all three picked: 3 parts incl. X1 (' + all.ids.join(',') + ')');
ok(!/not next to it|E_IMPORT_MISSING|left out/i.test(all.text), 'all three picked: no "not next to it" / E_IMPORT_MISSING');
await shot('all-three');

// 4. chooseRoot rules (project file wins, else the first by name) and a pick without a schematic
const r = await B.ev(async () => {
  const { chooseRoot } = await import('/src/import/index.ts');
  const F = n => new File(['x'], n);
  const a = chooseRoot([F('b.asc'), F('a.asc'), F('m.lib')]);
  const b = chooseRoot([F('s.kicad_sch'), F('p.kicad_pro')]);
  return { a: [a.root.name, a.extra.map(x => x.name), !!a.note], b: b.root.name, none: chooseRoot([F('m.lib')]) };
});
ok(r.a[0] === 'a.asc' && r.a[1].join() === 'b.asc,m.lib' && r.a[2], 'several schematics: the first by name is the root, a note says so');
ok(r.b === 'p.kicad_pro' && r.none === null, 'a project file wins; no schematic gives null');

const errs = B.takeErrors(); ok(errs.length === 0, 'no page errors ' + JSON.stringify(errs.slice(0, 2)));
console.log(fail ? `FAILED ${fail}` : 'ALL PASS'); await B.browser.close(); process.exit(fail ? 1 : 0);
