// Local tests, no network, no npm install: node test.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNotes, stripMarkdown, shorten } from './notes.mjs';
import { render, renderText } from './send.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const rels = JSON.parse(fs.readFileSync(path.join(here, 'fixtures-releases.json'), 'utf8'));   // the last 3 real releases
let n = 0; const t = (name, f) => { f(); n++; console.log('ok  ' + name); };

for (const r of rels) t(`real body ${r.tag_name}`, () => {
  const items = parseNotes(r.body);
  assert.ok(items.length >= 1 && items.length <= 6, 'count ' + items.length);
  for (const i of items) { assert.ok(i.length <= 131, i); assert.ok(!/[*`\[\]]|https?:/.test(i), 'markdown left: ' + i); assert.ok(!/^BetterSPICE .* built from/.test(i)); }
  assert.notDeepEqual(items, ['See the full notes on GitHub.']);
  console.log('    ' + JSON.stringify(items));
});
t('1.0.0 first item is the Report a problem bullet', () => assert.equal(parseNotes(rels.find(r => r.tag_name.endsWith('1.0.0')).body)[0], 'Report a problem to the developer'));
t('heading then bullets', () => assert.deepEqual(parseNotes('# Notes\n\nintro\n\n- one\n- **two** [x](http://a.b)\n\n## Other\n- no'), ['one', 'two x']));
t('bullets under the first heading only', () => assert.deepEqual(parseNotes('## A\ntext\n## B\n- b1'), ['b1']));
t('cap at 6', () => assert.equal(parseNotes('- 1\n- 2\n- 3\n- 4\n- 5\n- 6\n- 7\n- 8').length, 6));
t('wrapped bullet line joins', () => assert.deepEqual(parseNotes('- first\n  continues here\n- second'), ['first continues here', 'second']));
t('fallback line', () => { assert.deepEqual(parseNotes('Just text, no list.'), ['See the full notes on GitHub.']); assert.deepEqual(parseNotes(''), ['See the full notes on GitHub.']); assert.deepEqual(parseNotes(null), ['See the full notes on GitHub.']); });
t('crlf', () => assert.deepEqual(parseNotes('- a\r\n- b\r\n'), ['a', 'b']));
t('strip markdown', () => assert.equal(stripMarkdown('Use `Ctrl+S`, __bold__ and *em* <b>x</b> see https://x.y/z'), 'Use Ctrl+S, bold and em x see'));
t('shorten: long no label cuts at a sentence or word', () => { const s = shorten('word '.repeat(60)); assert.ok(s.length <= 131 && s.endsWith('…')); });
t('render fills every placeholder and escapes', () => {
  const tpl = fs.readFileSync(path.join(here, 'template.html'), 'utf8');
  const v = { version: '9.9.9', items: ['a <b> & "c"'], releaseUrl: 'https://x/y?a=1&b=2', unsubUrl: 'https://s/api/unsubscribe?t=ABC' };
  const h = render(tpl, v);
  assert.ok(!/\{\{[A-Z_]+\}\}/.test(h)); assert.ok(h.includes('a &lt;b&gt; &amp; &quot;c&quot;')); assert.ok(h.includes('unsubscribe?t=ABC'));
  assert.ok(renderText(v).includes('Unsubscribe: https://s/api/unsubscribe?t=ABC'));
});
console.log(`${n} tests passed`);
