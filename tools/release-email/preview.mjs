// Renders the release email from a notes file, as the sender will, and sends nothing.
//   node preview.mjs --version 1.2.0 --notes ../../docs/release/1.2.0-notes.txt --out D:/path/email-preview.html
// The body is built as scripts/release/release.py builds it, so the items are the ones the list gets.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNotes } from './notes.mjs';
import { render, renderText } from './send.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d = '') => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const version = arg('version');
const notesFile = arg('notes');
const out = arg('out', path.join(process.cwd(), `release-email-${version}.html`));
if (!version || !notesFile) { console.error('usage: node preview.mjs --version X.Y.Z --notes FILE [--out FILE]'); process.exit(2); }

const notes = fs.readFileSync(notesFile, 'utf8').trim();
const body = `BetterSPICE ${version}, built from COMMIT.\n\n${notes}\n\nInstalled copies find this release through the app's update check.`;
const items = parseNotes(body);
const v = {
  version, items,
  releaseUrl: `https://github.com/arwidcool/BetterSPICE/releases/tag/betterspice-v${version}`,
  unsubUrl: 'https://signup.bspicesim.com/api/unsubscribe?t=PREVIEW',
};
fs.writeFileSync(out, render(fs.readFileSync(path.join(here, 'template.html'), 'utf8'), v));
fs.writeFileSync(out.replace(/\.html$/, '') + '.txt', renderText(v));
console.log(`${items.length} items:`);
for (const t of items) console.log(`  - ${t}`);
console.log(`written ${out} and the .txt`);
