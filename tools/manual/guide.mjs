// The in-app guide (ui/src/guide): the same sources as the PDF manual, written to ui/public/guide/ at build time.
//   guide.json      parts, front matter and chapters as HTML (no page numbers), with their section ids
//   img/**/*.webp   every picture the text uses, resampled for the screen
// One source: tools/manual/content/*.mjs. build.mjs calls emitGuide() after every manual build, and
// `BS_GUIDE_ONLY=1 node tools/manual/build.mjs` writes only the guide (no PDF, no Chrome).
import { writeFileSync, readFileSync, mkdirSync, existsSync, statSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { root, imgDir, writeSure } from './lib.mjs';

export const guideDir = path.join(root, 'ui', 'public', 'guide');
const MAXW = 1400;

export function emitGuide(a, { PARTS, VERSION, DATE }, { check = false } = {}) {
  if (!check) mkdirSync(path.join(guideDir, 'img'), { recursive: true });
  const used = new Set();
  const units = a.units.filter(u => u.key !== 'toc').map(u => {
    let html = u.html
      .replace(/<a class="back" href="#toc">Contents<\/a><a href="#index">Index<\/a>/g, '')
      .replace(/ style="page:[^"]*"/g, '')
      // the manual's class names (ex, menu, pin, kind, ...) are also the app's: prefixed, so neither styles the other
      .replace(/ class="([^"]*)"/g, (m, c) => ` class="${c.split(/\s+/).filter(Boolean).map(x => 'm-' + x).join(' ')}"`)
      .replace(/<img src="img\/([^"]+?)\.jpg"/g, (m, f) => { used.add(f); return `<img loading="lazy" decoding="async" src="img/${f}.webp"`; });
    const subs = (u.subs ?? []).map(s => ({ id: s.id, n: s.n, title: s.title }));
    const { subs: _s, html: _h, ...rest } = u;
    return { ...rest, subs, html };
  });
  // stable names for the sections ("menus#help"): the manual's chapter numbers move whenever a chapter is added, so the app's
  // F1 map (ui/src/guide/helpMap.ts) names a section by chapter key and title, and the guide resolves it to the current id
  const strip = t => String(t).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const anchors = {};
  for (const u of units) for (const s of u.subs) {
    const k = `${u.key}#${strip(s.title)}`;
    if (anchors[k]) throw new Error(`two sections of "${u.key}" are called "${strip(s.title)}": the F1 map names a section by its chapter and title, so give one of them another title`);
    anchors[k] = s.id;
  }
  const parts = PARTS.map(p => ({ id: p.id, roman: p.roman, title: p.title, blurb: p.blurb, reference: !!p.reference, chapters: p.chapters.map(c => c.key) }));
  const json = JSON.stringify({ version: VERSION, date: DATE, parts, units, anchors });
  // check: say whether public/guide/guide.json is what the manual sources write now (ui/tests/guide-fresh.test.mjs)
  if (check) { const cur = existsSync(path.join(guideDir, 'guide.json')) ? readFileSync(path.join(guideDir, 'guide.json'), 'utf8') : ''; return { fresh: cur === json, units: units.length }; }
  writeSure(path.join(guideDir, 'guide.json'), json);
  // pictures: only those the text uses, to webp at no more than MAXW pixels wide
  const todo = [...used].filter(f => {
    const src = path.join(imgDir, f + '.jpg'), out = path.join(guideDir, 'img', f + '.webp');
    return existsSync(src) && (!existsSync(out) || statSync(out).mtimeMs < statSync(src).mtimeMs);
  });
  const missing = [...used].filter(f => !existsSync(path.join(imgDir, f + '.jpg')));
  if (todo.length) {
    execFileSync('python', ['-c', `
import json, sys, os
from PIL import Image
for j in json.loads(sys.stdin.read()):
    im = Image.open(j['src']).convert('RGB')
    if im.width > ${MAXW}:
        im = im.resize((${MAXW}, round(im.height * ${MAXW} / im.width)), Image.LANCZOS)
    os.makedirs(os.path.dirname(j['out']), exist_ok=True)
    im.save(j['out'], 'WEBP', quality=72, method=5)
`], { input: JSON.stringify(todo.map(f => ({ src: path.join(imgDir, f + '.jpg'), out: path.join(guideDir, 'img', f + '.webp') }))), encoding: 'utf8', cwd: root });
  }
  // drop pictures the text no longer uses
  const walk = d => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
  let dropped = 0;
  for (const f of walk(path.join(guideDir, 'img'))) {
    const rel = path.relative(path.join(guideDir, 'img'), f).replace(/\\/g, '/').replace(/\.webp$/, '');
    if (!used.has(rel)) { rmSync(f); dropped++; }
  }
  console.log(`guide: ${units.length} units, ${used.size} pictures (${todo.length} converted, ${dropped} dropped, ${missing.length} missing${missing.length ? ': ' + missing.slice(0, 5).join(', ') : ''})`);
  return { units, missing };
}
