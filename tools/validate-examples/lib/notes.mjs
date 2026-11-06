// Explanatory text on the example sheets. The text lives in examples/_notes/<category folder>.json, not in the
// generators, so one category has one owner and a rebuild cannot lose it:
//   { "<slug>": [ { "sheet": "Comparator", "at": [x, y], "text": "line one\nline two" } ] }
// "sheet" is the sub-sheet's name; leave it out for the top sheet. `at` is the grid position of the first line's left end.
//
// A note carries no size, so it always follows the app's own default (DEFAULT_TEXT in ui/src/editor/extras.ts).
// withNotes() also moves older notes that were hard-coded at 0.5 onto that default.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const cache = new Map();

export function notesOf(dir) {
  if (!cache.has(dir)) {
    const p = join(root, 'examples/_notes', dir + '.json');
    cache.set(dir, existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {});
  }
  return cache.get(dir);
}

// Notes are written as plain sentences; lines are broken here, at spaces, so a formula written without spaces stays whole.
// A line break in the text starts a new line. `wrap` on a note sets its width in characters (default 60).
function wrap(text, width) {
  return String(text).split('\n').map(par => {
    const lines = []; let cur = '';
    for (const w of par.split(' ')) {
      if (cur && (cur + ' ' + w).length > width) { lines.push(cur); cur = w; } else cur = cur ? cur + ' ' + w : w;
    }
    lines.push(cur);
    return lines.join('\n');
  }).join('\n');
}

const docs = d => [d, ...(d.sheets || []).flatMap(s => (s.doc ? docs(s.doc) : []))];

// The hand-drawn TPS54202 example keeps its own sizes (0.45 captions, 0.75 headings), from its own generator.
const KEEP_SIZES = new Set(['tps54202-buck-adjustable']);

/** doc with its notes from examples/_notes applied, replacing any applied earlier. */
export function withNotes(doc, dir, slug) {
  for (const d of docs(doc)) {
    if (!d.graphics) continue;
    d.graphics = d.graphics.filter(g => !g.explain);
    if (!KEEP_SIZES.has(slug)) for (const g of d.graphics) if (g.kind === 'text' && g.size === 0.5) delete g.size;
    if (!d.graphics.length) delete d.graphics;
  }
  for (const n of notesOf(dir)[slug] || []) {
    const d = n.sheet ? (doc.sheets || []).find(s => s.name === n.sheet)?.doc : doc;
    if (!d) throw new Error(`${dir}/${slug}: no sheet named "${n.sheet}"`);
    // "replace": the text of an older generator note that starts with this prefix is dropped (it sat far from the circuit)
    if (n.replace && d.graphics) d.graphics = d.graphics.filter(g => !(g.kind === 'text' && !g.explain && String(g.text).startsWith(n.replace)));
    (d.graphics ||= []).push({ kind: 'text', at: n.at, text: wrap(n.text, n.wrap || 60), explain: true });
  }
  return doc;
}
