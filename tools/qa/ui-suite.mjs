// The beta UI suite (WP3): one app start, every family of checks in the same page, one JSON line per check.
//   python tools/qa/ui-suite.py --exe <harness exe> --tier quick [--only B3-13] [--family b3-10] [--lane 2]
// or, by hand:  python tools/qa/real-exe.py --exe X --scratch D --identifier I --port P -- node tools/qa/ui-suite.mjs --tier quick
// Families live in tools/qa/ui-suite/f*.mjs (each registers its checks with check()). Tier tags: quick (every commit),
// prerelease (every release), weekly. --list prints the checks without starting anything.
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runAll } from './ui-suite/core.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (n, d = null) => { const i = argv.indexOf('--' + n); return i < 0 ? d : (argv[i + 1] ?? true); };
const tier = arg('tier', 'quick');
const esc = s => s.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const only = arg('only') ? new RegExp('^(' + String(arg('only')).split(',').map(esc).join('|') + ')') : null;
const family = arg('family') ? String(arg('family')).split(',') : null;
const list = argv.includes('--list'), exact = argv.includes('--exact');
const scratch = process.env.BS_SCRATCH ?? path.join(process.env.TEMP ?? '.', 'ui-suite');
const out = path.join(scratch, 'files');
const files = readdirSync(path.join(here, 'ui-suite')).filter(f => /^f\d.*\.mjs$/.test(f)).sort();
for (const f of files) await import(pathToFileURL(path.join(here, 'ui-suite', f)).href);
const rc = await runAll({ tier, exact, only, family, list, out, shots: path.join(scratch, 'shots'), dialogQueue: path.join(scratch, 'dialogs.txt'), deadlineMs: Number(arg('deadline', 3300)) * 1000 });
process.exit(rc);
