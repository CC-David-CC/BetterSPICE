// B3-04 (beta suite, WP3), item 3.7 rewrite: the tours are data (tutorial/steps-quick.ts QUICK, steps-full.ts
// CHAPTERS). The checks import that data and the real command registry (shell/coreCommands.ts,
// panels/library/taxkeys.ts, guide/context.ts as the app registers them) and assert on the objects: the step ids are
// unique and shaped alike, every step has a title and a body, every Try-it step has its wait text, done text and
// check, and every {key:command} names a command that is registered and has a key now. The one kept text check is
// the selector cross-reference: whether a CSS selector the tour points at exists can only be seen in the UI sources
// here (no DOM runner is installed; the browser suite runs the tours for real).
// The real modules run in a child node process (see browser-stub.mjs: the app modules keep node's loop alive).
// Run: node --test ui/tests/tour-integrity.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBrowserChecks, childMain, uiRoot } from './browser-stub.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, '..', 'src');

/** The child: register the commands as the app start does, read the tour data, report what it found. */
async function checks(M) {
  M.CC.registerCoreCommands();
  M.G.installGuideKeys();
  // the taxonomy the Place menu registers its family keys from is the product file in ui/public
  globalThis.fetch = async url => {
    const p = String(url).replace(/^https?:\/\/[^/]+\//, '');
    return { ok: true, headers: { get: () => 'application/json' }, json: async () => JSON.parse(fs.readFileSync(path.join(uiRoot, 'public', p), 'utf8')) };
  };
  await M.T.registerTaxonomyHotkeys();
  const quick = M.Q.QUICK;
  const chapters = M.F.CHAPTERS;
  const steps = [...quick, ...chapters.flatMap(c => c.steps)];
  const ids = steps.map(s => s.id);
  const seen = new Map();
  for (const id of ids) seen.set(id, (seen.get(id) ?? 0) + 1);
  const keys = new Map();
  const selectors = [];
  for (const s of steps) {
    for (const m of JSON.stringify(s).matchAll(/\{key:([\w.]+)\}/g)) keys.set(m[1], (keys.get(m[1]) ?? 0) + 1);
    for (const t of s.targets ?? []) if (t && t.sel) selectors.push({ step: s.id, sel: t.sel });
    if (s.anchor?.sel) selectors.push({ step: s.id, sel: s.anchor.sel });
  }
  return {
    counts: { quick: quick.length, chapters: chapters.length, full: steps.length - quick.length },
    chapterIds: chapters.map(c => c.id),
    chapterStepCounts: chapters.map(c => c.steps.length),
    duplicateIds: [...seen].filter(([, n]) => n > 1).map(([id]) => id),
    badShape: ids.filter(x => !/^[a-z]+-[\w-]+$/.test(x)),
    badTitles: steps.filter(s => typeof s.title !== 'string' || !s.title.trim()).map(s => s.id),
    badBodies: steps.filter(s => typeof s.body !== 'string' || !s.body.trim()).map(s => s.id),
    badTryIt: steps.flatMap(s => {
      if (!s.tryIt) return [];
      const bad = [];
      if (typeof s.tryIt.wait !== 'string' || !s.tryIt.wait.trim()) bad.push(`${s.id} lacks wait`);
      if (typeof s.tryIt.done !== 'string' || !s.tryIt.done.trim()) bad.push(`${s.id} lacks done`);
      if (typeof s.tryIt.check !== 'function') bad.push(`${s.id} lacks check`);
      return bad;
    }),
    // a {key:command} must name a registered command whose hint shows a key ("Press {key:x}" must read a key)
    unregisteredKeys: [...keys].filter(([id]) => !M.K.getCommand(id)).map(([id]) => id),
    keylessKeys: [...keys].filter(([id]) => M.K.getCommand(id) && !M.K.hotkeyOf(id)).map(([id]) => id),
    selectors,
  };
}

if (process.env.BSPICE_CHECK_CHILD) await childMain(checks);

const d = await runBrowserChecks(import.meta.url, [['Q', 'tutorial/steps-quick.ts'], ['F', 'tutorial/steps-full.ts'], ['K', 'shell/commands.ts'], ['CC', 'shell/coreCommands.ts'], ['G', 'guide/context.ts'], ['T', 'panels/library/taxkeys.ts']]);

test('the tours are data the test reads, not source it slices (the scan is not empty)', () => {
  assert.ok(d.counts.quick >= 8, `quick: ${d.counts.quick} steps`);
  assert.ok(d.counts.full >= 55, `full: ${d.counts.full} steps`);
});

test('step ids are unique and shaped alike', () => {
  assert.deepEqual(d.duplicateIds, [], 'duplicate step ids');
  assert.deepEqual(d.badShape, [], 'step ids that do not look like q-name or w-name');
});

test('every step has a title and a body', () => {
  assert.deepEqual([...d.badTitles, ...d.badBodies], []);
});

test('every Try-it step has its wait text, done text and check', () => {
  assert.deepEqual(d.badTryIt, []);
});

test('every {key:command} in a tour text names a registered command that shows a key', () => {
  assert.deepEqual(d.unregisteredKeys, [], 'not registered');
  assert.deepEqual(d.keylessKeys, [], 'registered but has no key to show');
});

// Kept as a cross-reference (the reason is in the header): whether a selector matches can only be seen in the UI
// sources here. The selectors themselves come from the tour data, not from a source slice.
test('every selector a step points at names a class, id or label that exists in the UI sources', () => {
  const read = f => fs.readFileSync(path.join(SRC, f), 'utf8');
  const all = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!/^(wasm|node_modules)$/.test(e.name)) walk(p); }
      else if (/\.(tsx?|css)$/.test(e.name)) all.push([path.relative(SRC, p).replace(/\\/g, '/'), fs.readFileSync(p, 'utf8')]);
    }
  })(SRC);
  const everything = all.filter(([f]) => !f.startsWith('tutorial/')).map(x => x[1]).join('\n');
  const bad = [];
  for (const { step, sel } of d.selectors) {
    for (const one of String(sel).split(',')) {
      for (const tok of one.matchAll(/\.([A-Za-z][\w-]*)|#([A-Za-z][\w-]*)|\[aria-label[*^$]?=["']?([^\]"']+)["']?\]|\[data-([\w-]+)/g)) {
        const word = tok[1] ?? tok[2] ?? tok[3] ?? tok[4];
        if (!word) continue;
        if (!new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(everything)) bad.push(`${step}: ${one.trim()} (no "${word}" in the UI sources)`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

test('the quick tour has its eight steps and the full tour its eleven chapters', () => {
  assert.equal(d.counts.chapters, 11, `chapters: ${d.chapterIds.join(',')}`);
  assert.equal(d.counts.quick, 8, 'steps-quick.ts says eight steps');
  assert.ok(d.counts.full >= 55, `the full tour has ${d.counts.full} steps`);
  assert.deepEqual(d.chapterStepCounts.filter(n => n === 0), [], 'a chapter with no steps');
});
