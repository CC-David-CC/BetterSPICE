// Renders the release email for a version, as the sender will, and sends nothing.
//   node preview.mjs --version 1.2.0 [--notes ../../docs/release/1.2.0-notes.txt] --out D:/path/email-preview.html
// With releases/<version>/ the designed mail is used and --notes is not needed. Its cid: images point at the local files,
// so the preview shows them. Without it, template.html with the items from the notes file, built as scripts/release/release.py builds the body.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseNotes } from './notes.mjs';
import { designFor, renderMail, checkMail } from './send.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d = '') => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const version = arg('version');
const notesFile = arg('notes');
const out = arg('out', path.join(process.cwd(), `release-email-${version}.html`));
const design = version ? designFor(version) : null;
if (!version || (!design.embed && !notesFile)) { console.error('usage: node preview.mjs --version X.Y.Z [--notes FILE] [--out FILE]'); process.exit(2); }

const notes = notesFile ? fs.readFileSync(notesFile, 'utf8').trim() : '';
const body = `BetterSPICE ${version}, built from COMMIT.\n\n${notes}\n\nInstalled copies find this release through the app's update check.`;
const items = parseNotes(body);
const v = {
  version, items,
  releaseUrl: `https://github.com/arwidcool/BetterSPICE/releases/tag/betterspice-v${version}`,
  unsubUrl: 'https://signup.bspicesim.com/api/unsubscribe?t=PREVIEW',
};
const m = renderMail(design, v);
const problems = checkMail(m, v.unsubUrl);
const img = path.join(here, 'releases', version, 'img');
const view = m.html.replace(/(["'(])cid:([^"')\s]+)/g, (s, q, f) => (m.attachments.some(a => a.cid === f) ? q + pathToFileURL(path.join(img, f)).href : s));
fs.writeFileSync(out, view);
fs.writeFileSync(out.replace(/\.html$/, '') + '.txt', m.text);
const bytes = Buffer.byteLength(m.html) + Buffer.byteLength(m.text) + m.attachments.reduce((a, x) => a + Math.ceil(x.content.length / 3) * 4 * 78 / 76, 0);
console.log(`mail: ${design.source}, ${m.attachments.length} images embedded, about ${Math.round(bytes / 1024)} KB`);
if (!design.embed) { console.log(`${items.length} items:`); for (const t of items) console.log(`  - ${t}`); }
console.log(problems.length ? `NOT SENDABLE: ${problems.join('; ')}` : 'guard: ok');
console.log(`written ${out} and the .txt`);
if (problems.length) process.exit(1);
