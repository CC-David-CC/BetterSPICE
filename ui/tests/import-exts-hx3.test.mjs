// Bug hunt HX3 round 2, item 3.7 rewrite: the file types File > Import offers, a dropped file and the importer accept
// are the same list, and it holds .eprj2: an EasyEDA Pro V3 local project (SQLite, read by the .eprj reader) could not
// be picked in the Import dialog (desktop filter, browser accept list) or dropped, though the importer reads it.
//
// What this runs now: the real UI modules (ui/src/import/index.ts IMPORT_ACCEPT and chooseRoot, the browser picker of
// panels/import/importer.ts through runImport, and shell/dropFiles.ts openDroppedFiles) in a child node process, and
// the real CLI `bspice import` on one file of every offered extension. The importer must answer a file *of that type*
// with a format-level error (what is wrong with this file), never with "is not a schematic this importer reads" (a
// type it does not know). The one data check left is the Rust IMPORT_EXTS table against the UI list: the CLI has no
// command that prints the list, so the importer->UI direction is read as a cross-language table, not as behaviour.
// The drop checks read the importer's answer, not one wording: a tree without the WASM package says the engine is not
// built in the page, and a tree with it answers with a load / import error (the child stubs fetch, so "no network").
// Both come from the import branch of dropFiles.ts, so either proves the drop reached the importer; see reachedImporter.
// Run: node --test ui/tests/import-exts-hx3.test.mjs  (the CLI checks need BSPICE_BIN, or a debug bspice build)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { runBrowserChecks, childMain } from './browser-stub.mjs';

/** The importer's answer to one drop, in either of the two shapes the tree it runs on can give: without the WASM
 *  package `importFile` refuses with "the importer needs the WebAssembly engine"; with it, the package load or the
 *  import itself fails (this child stubs fetch, so "Could not open …: no network in this test"). Both leave the import
 *  branch of dropFiles.ts as a `Could not open dropped.<ext>: …` toast and neither is the "BetterSPICE opens .bsc
 *  circuits…" fall-through, so either one proves the drop reached the importer, which is what this test is for. The
 *  answer must change the same way the tree does, so the test does not care which tree it runs on. */
function reachedImporter(ext, toast) {
  return toast.includes('importer needs the WebAssembly engine') || toast.startsWith(`Could not open dropped.${ext}: `);
}

/** The child: what the Import dialog and a drop do with every offered type (real modules). */
async function uiChecks(M, stub) {
  const exts = M.I.IMPORT_ACCEPT.split(',').map(s => s.slice(1));
  await M.IM.runImport();
  const picker = stub.inputs.map(i => i.accept).filter(Boolean);
  const drops = {};
  for (const ext of exts) {
    // the await runs the import branch to its end (its catch shows the toast), so the last toast is that answer
    await M.DF.openDroppedFiles([{ name: 'dropped.' + ext, text: async () => '' }]);
    drops[ext] = String(M.U.toasts.peek().slice(-1)[0]?.text ?? '');
  }
  const roots = {};
  for (const ext of exts) roots[ext] = !!M.I.chooseRoot([{ name: 'picked.' + ext }]);
  roots.unsupported = M.I.chooseRoot([{ name: 'notes.txt' }]);
  roots.projectWins = M.I.chooseRoot([{ name: 'a.kicad_sch' }, { name: 'a.kicad_pro' }])?.root?.name;
  return { exts, picker, drops, roots };
}

if (process.env.BSPICE_CHECK_CHILD) await childMain(uiChecks);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const exe = [process.env.BSPICE_BIN, process.env.BSPICE_EXE, path.join(root, 'target/debug/bspice.exe'), path.join(root, 'target/debug/bspice')].find(p => p && fs.existsSync(p));
const noExe = exe ? false : 'no bspice binary (set BSPICE_BIN or build it: cargo build -p bs-cli): skipped';
if (noExe) console.log(noExe);
const tmp = fs.mkdtempSync(path.join(process.env.BSPICE_TMP || os.tmpdir(), 'import-exts-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

// one file per type whose content is of that type but broken: the reader for that type answers, so the message is
// about the file, not about a type the importer does not know
const XML = '<?xml version="1.0"?><MSMElectronicsWorkbench><x/></MSMElectronicsWorkbench>';
const CONTENT = {
  zip: 'PK\x03\x04garbage', epro: 'PK\x03\x04garbage', epro2: 'PK\x03\x04garbage',
  eprj: 'SQLite format 3\x00garbage', eprj2: 'SQLite format 3\x00garbage',
  ms10: XML, ms11: XML, ms12: XML, ms13: XML, ms14: XML,
};
const cli = ext => {
  const file = path.join(tmp, `probe-${ext}.${ext}`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, '');
  if (CONTENT[ext] && fs.statSync(file).size === 0) fs.writeFileSync(file, CONTENT[ext]);
  const r = spawnSync(exe, ['import', file], { encoding: 'utf8', timeout: 30000, input: '', env: { ...process.env, BSPICE_PORT: '1' } });
  const out = String(r.stdout || '') + String(r.stderr || '');
  let diag;
  try { diag = JSON.parse(out.trim().split('\n')[0]); } catch { diag = { code: 'NO-JSON', message: out.trim().slice(0, 300) }; }
  return { status: r.status, code: diag.code, message: String(diag.message || ''), fix: String(diag.fix || '') };
};

const d = await runBrowserChecks(import.meta.url, [['I', 'import/index.ts'], ['IM', 'panels/import/importer.ts'], ['DF', 'shell/dropFiles.ts'], ['U', 'state/ui.ts']]);

test('the importer reads every file type the Import dialog offers', { skip: noExe }, () => {
  const bad = [];
  for (const ext of d.exts) {
    const r = cli(ext);
    if (r.status !== 1) bad.push(`.${ext}: exit ${r.status}`);
    else if (!/^E_IMPORT_(FORMAT|PARSE|MISSING)$/.test(r.code)) bad.push(`.${ext}: ${r.code}`);
    else if (r.message.includes('is not a schematic this importer reads')) bad.push(`.${ext} is offered but the importer refuses the type: ${r.message}`);
  }
  assert.deepEqual(bad, []);
});

test('the Import dialog and a drop offer exactly the types the importer reads', () => {
  assert.ok(d.exts.length >= 20, `offered types: ${d.exts.length}`);
  const companions = new Set(['.asy', '.lib', '.sub', '.mod', '.inc', '.sym', '.kicad_sym', '.kicad_pcb']);
  const picker = new Set(d.picker[0].split(',').filter(x => x && !companions.has(x)).map(x => x.slice(1)));
  assert.deepEqual([...picker].sort(), [...d.exts].sort(), 'the browser file picker list');
  const bad = [];
  for (const ext of d.exts) {
    if (d.roots[ext] !== true) bad.push(`.${ext} is not taken as a schematic root`);
    const toast = d.drops[ext];
    if (toast.includes('BetterSPICE opens .bsc circuits')) bad.push(`a dropped .${ext} is not imported: ${toast}`);
    else if (!reachedImporter(ext, toast)) bad.push(`a dropped .${ext} did not reach the importer: ${toast}`);
  }
  assert.deepEqual(bad, []);
  assert.equal(d.roots.unsupported, null, 'a .txt is not a schematic root');
  assert.equal(d.roots.projectWins, 'a.kicad_pro', 'a project file wins over the sheets picked with it');
});

test('an EasyEDA Pro V3 local project (.eprj2) is offered', () => {
  assert.ok(d.exts.includes('eprj2'), JSON.stringify(d.exts));
});

// Kept data check (the reason is in the header): the Rust table is the importer side of the same list, and no CLI
// command prints it. The reading behaviour above proves the UI types are read; this proves the importer adds none
// the UI does not offer.
test('the importer table and the UI list are the same file types', () => {
  const src = fs.readFileSync(path.join(root, 'crates/bs-import/src/lib.rs'), 'utf8');
  const decl = /IMPORT_EXTS[^=]*=\s*\[([\s\S]*?)\];/.exec(src);
  assert.ok(decl, 'IMPORT_EXTS is not declared in crates/bs-import/src/lib.rs');
  const rust = [...decl[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual([...rust].sort(), [...d.exts].sort());
});
