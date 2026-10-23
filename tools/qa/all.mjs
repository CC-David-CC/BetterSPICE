// Runs every UI QA script against one running preview server and prints a one-line result per script.
//   node tools/qa/all.mjs [--url http://localhost:4390/] [--skip ai-bridge,examples]
// Start the server first: cd ui && npx vite build && npx vite preview --port 4390
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { opt, root } from './lib.mjs';

const url = opt('--url', 'http://localhost:4390/');
const skip = new Set((opt('--skip', '') || '').split(',').filter(Boolean));
const node = process.execPath;
const runs = [
  ['e2e', ['tools/e2e/run.mjs', '--url', url], /e2e: (\d+)\/(\d+) checks passed/],
  ['menus', ['tools/qa/menus.mjs', '--url', url], /(\d+) entries, (\d+) with no visible effect, (\d+) with errors/],
  ['keys', ['tools/qa/keys.mjs', '--url', url], null],
  ['parts', ['tools/qa/parts.mjs', '--url', url], /(\d+) parts, (\d+) with problems/],
  ['examples', ['tools/qa/examples.mjs', '--all', '--url', url], /(\d+) examples, (\d+) flagged/],
  ['features', ['tools/qa/features.mjs', '--url', url], /(\d+)\/(\d+) pass/],
  ['editor', ['tools/qa/editor.mjs', '--url', url], /(\d+) failure\(s\)/],
  ['audit', ['tools/ui-audit/audit.mjs', url, '--no-shots'], /(PASS|FAIL): (\d+) problem/],
  ['hotkeys', ['tools/ui-audit/hotkeys.mjs', url, '--check'], /(\d+) conflict/],
  ['desktop', ['tools/qa/desktop-shell.mjs', '--url', url], null],
  ['ai-bridge', ['tools/qa/ai-bridge.mjs', '--url', url, '--port', '47861'], /mcp-e2e \(\w+\): (\d+) passed, (\d+) failed/],
];
let bad = 0;
for (const [name, args, re] of runs) {
  if (skip.has(name)) continue;
  const t0 = Date.now();
  const r = spawnSync(node, args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 3600_000 });
  const out = (r.stdout || '') + (r.stderr || '');
  // menus: Undo / Redo / Paste staying disabled with nothing to undo or paste is correct
  const fails = out.split('\n').filter(l => /^(FAIL|BAD |ERR )/.test(l) && !/still disabled/.test(l));
  const m = re ? out.match(re) : null;
  const ok = r.status === 0 && !fails.length;
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(10)} ${m ? m[0] : `exit ${r.status}`}  ${Math.round((Date.now() - t0) / 1000)} s${fails.length ? '\n      ' + fails.slice(0, 8).join('\n      ') : ''}`);
}
console.log(bad ? `${bad} script(s) failed` : 'all QA scripts pass');
process.exit(bad ? 1 : 0);
