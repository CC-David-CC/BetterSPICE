// The voice lint over each body of BetterSPICE text, with what is allowed and why (tools/voice/lint.mjs has the rules,
// tools/voice/texts.mjs finds the text). Used by ui/tests/voice-lint.test.mjs and tools/manual/build.mjs. The bar is
// zero hits: each function returns the hits left, as one line each.
//   node tools/voice/check.mjs [ui|pages|rust|docs|manual]...   prints the hits, exit code 1 when there are any
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { lintText, lintMarkdown, proseOf } from './lint.mjs';
import { uiTexts, pageTexts, rustTexts, docFiles, jsTexts, looksProse, root } from './texts.mjs';

/** Code and data whose hits are not prose: [where (regex on file:line), rule ids or null for all, why] */
export const ALLOW = [
  [/^(ui\/src\/panels\/inspector\/(mculang\.ts|CodeTab\.tsx)|ui\/src\/engine\/js\/j2\/mcu-(lang|syntax)\.ts|crates\/bs-engine\/src\/devices\/ext\/mcu_(lang|syntax|run)\.rs)/, ['LT90', 'LT91'], 'the MCU language: 10ms, pwm 25kHz and 50% are its literal syntax'],
  [/^ui\/src\/editor\/symbols\/ext-pins\.ts/, ['LT90'], 'pin names of logic chips (1A, 2A)'],
  [/^crates\/bs-parts\/src\/quick\.rs/, ['LT90'], 'relay contact forms 1A, 2A'],
  [/^ui\/src\/panels\/library\/(datasheet-|key-figures)/, null, 'vendor datasheet titles, quoted as the maker wrote them'],
  [/^ui\/src\/editor\/symbols\/symdoc\.ts/, ['LT4'], 'a generated table of pin mappings (a -> b), for developers'],
  [/^crates\/bs-ngspice\/src\/crtquiet\.rs/, null, 'text of the C runtime that the code matches, not ours'],
  [/^(crates\/bs-cli\/src\/main\.rs|crates\/bs-verify\/src\/html\.rs)/, ['LT2'], 'the verify status token PASS! (a known ngspice difference)'],
  [/^ui\/src\/panels\/scope\/ScopeMenu\.tsx|^ui\/src\/shell\/menus?\.tsx/, ['LT4'], 'menu check marks and submenu arrows drawn as text'],
  [/^crates\/bs-models\/src\/(ic|pspice_validate)\.rs/, ['LT95'], 'validate notes stored in the catalog records (ui/public/catalog model-status): the wording changes with the next catalog rebuild, so old and new notes stay alike'],
];

/** Documents that quote the app's own on-screen labels, the MCU language or pin names: [file, rule ids, context, why] */
export const ALLOW_DOC = [
  [/tools\/manual\/content\/mcu\.mjs$/, ['LT90', 'LT91'], /./, 'the MCU language chapter: 10ms, pwm 25kHz are its syntax'],
  [/tools\/manual\/content\/(learn|parts-models)\.mjs$/, ['LT4'], /pin chips|Device pins/, 'the Part Wizard’s device pin chips read "in → 1" on screen'],
  [/tools\/manual\/content\/part2\.mjs$/, ['LT4'], /← back/, 'the library’s "← back" button, as labelled'],
  [/tools\/manual\/content\/part3\.mjs$/, ['LT3', 'LT4'], /✓/, 'the trace picker’s tick, as drawn'],
  [/tools\/manual\/content\/fix\.mjs$/, ['LT4'], /→ text/, 'the Console echoes a sent line as "→ text"'],
  [/tools\/manual\/content\/fix\.mjs$/, ['LT2'], /Assertion failed!/, 'the title of the C runtime’s own box, quoted'],
  [/tools\/manual\/content\/devices-ext-b\.mjs$/, ['LT90'], /VMOT, GND, 1A, 1B, 2A/, 'stepper driver pin names'],
  [/tools\/manual\/content\/calc-filter\.mjs$/, ['LT90'], /Z-parameters/, 'a formula (2A), not a current'],
  [/docs\/USER_GUIDE\.md$|tools\/manual\/content\/part1\.mjs$/, ['LT81'], /Save to keep/, 'the app’s own restore message, quoted'],
];

const allowed = (at, id) => ALLOW.some(([re, ids]) => re.test(at) && (!ids || ids.includes(id)));
const allowedDoc = (f, id, ctx) => { const n = f.replace(/\\/g, '/'); return ALLOW_DOC.some(([re, ids, c]) => re.test(n) && ids.includes(id) && c.test(ctx ?? '')); };
// an icon button or a key cap: the string is only symbols
const glyphOnly = s => !/[A-Za-z]{2}/.test(s);
const glyph = (id, s) => (id === 'LT3' || id === 'LT4') && glyphOnly(s);
// a source line may carry `voice-lint: allow LT90` (a comment) for a hit that is not prose
const MARK = /voice-lint: allow (LT\d+(?:,\s*LT\d+)*)/;
const marked = (line, id) => { const m = MARK.exec(line ?? ''); return !!m && m[1].split(/,\s*/).includes(id); };
// JSX attributes a person reads (an SVG width="100%" is not one)
const TEXT_ATTRS = /^(title|aria-label|aria-description|aria-roledescription|placeholder|alt|label|hint|ph|heading|note|help|text|tip|summary|caption|message)$/;
const isProse = t => t.kind === 'jsx' || (t.kind === 'attr' && TEXT_ATTRS.test(t.attr ?? '')) || looksProse(t.s);

/** Hits in pieces of code text (UI strings, page templates, Rust literals). */
export function codeHits(texts) {
  const out = [];
  for (const t of texts) {
    if (!isProse(t)) continue;
    for (const h of lintText(proseOf(t.s))) {
      if (allowed(t.at, h.id) || marked(t.line, h.id) || glyph(h.id, t.s)) continue;
      out.push(`${t.at} ${h.id} '${h.match}' in "${t.s.replace(/\s+/g, ' ').slice(0, 90)}" (${h.instead})`);
    }
  }
  return out;
}

/** Hits in Markdown files and in the manual's content modules (HTML in template strings). */
export function docHits(files = docFiles()) {
  const out = [];
  for (const f of files) {
    const rel = path.relative(root, f).replace(/\\/g, '/');
    if (f.endsWith('.md')) {
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      for (const h of lintMarkdown(lines.join('\n'))) if (!allowedDoc(f, h.id, lines[h.line - 1])) out.push(`${rel}:${h.line} ${h.id} '${h.match}' (${h.instead})`);
      continue;
    }
    for (const t of jsTexts(f)) {
      if (t.kind !== 'template' && t.kind !== 'string') continue;
      const p = proseOf(t.s);
      for (const h of lintText(p)) if (!marked(t.line, h.id) && !glyph(h.id, p) && !allowedDoc(f, h.id, t.s)) out.push(`${t.at} ${h.id} '${h.match}' in "${p.replace(/\s+/g, ' ').trim().slice(0, 90)}" (${h.instead})`);
    }
  }
  return out;
}

export const manualFiles = () => docFiles().filter(f => /[\\/]tools[\\/]manual[\\/]content[\\/]/.test(f));
export const uiHits = () => codeHits(uiTexts());
export const pageHits = () => codeHits(pageTexts());
export const rustHits = () => codeHits(rustTexts());
export const manualHits = () => docHits(manualFiles());

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const what = process.argv.slice(2).length ? process.argv.slice(2) : ['ui', 'pages', 'rust', 'docs'];
  const run = { ui: uiHits, pages: pageHits, rust: rustHits, docs: () => docHits(), manual: manualHits };
  let n = 0;
  for (const w of what) { const h = run[w](); n += h.length; for (const l of h) console.log(l); console.log(`${w}: ${h.length} hit(s)`); }
  process.exit(n ? 1 : 0);
}
