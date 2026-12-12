// Writes the English language pack ui/public/lang/en.json from the text inventory (inventory.mjs): every text a user
// can see, keyed by itself. It is the baseline: the app counts each pack against it, and a translator copies it and
// replaces the values. {x} stands for a part the app fills in.
//
//   node tools/text/en-pack.mjs [--out ui/public/lang/en.json] [--version 1.2.0]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const OUT = path.resolve(opt('--out', path.join(repo, 'ui', 'public', 'lang', 'en.json')));
const VERSION = opt('--version', JSON.parse(fs.readFileSync(path.join(repo, 'ui', 'package.json'), 'utf8')).version);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-en-pack-'));
try {
  execFileSync(process.execPath, [path.join(here, 'inventory.mjs'), '--out', tmp, '--summary', path.join(tmp, 'summary.md')], { stdio: 'ignore' });
  const rows = JSON.parse(fs.readFileSync(path.join(tmp, 'inventory.json'), 'utf8'));
  // markup the inventory picks up from SVG and HTML templates is not text
  const keep = t => /[A-Za-z]{2}/.test(t) && !/^\s*</.test(t);
  const texts = [...new Set(rows.map(r => r.text).filter(keep))].sort((a, b) => a.localeCompare(b, 'en'));
  const pack = { _language_native: 'English', _language_english: 'English', _code: 'en', _author: 'BetterSPICE', _version: VERSION };
  for (const t of texts) pack[t] = t;
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(pack, null, 1) + '\n');
  console.log(`${texts.length} texts -> ${path.relative(repo, OUT)}`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
