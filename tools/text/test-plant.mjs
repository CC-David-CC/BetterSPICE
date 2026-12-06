// Proof for the text inventory (T1): plants one string of every surface type in a temp copy (never in ui/src) and
// checks the extractor finds each one, and that excluded places (tests, console.log, dev guard) stay out.
//   node tools/text/test-plant.mjs [temp dir]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = path.resolve(process.argv[2] || 'D:/BetterSPICE-temp/agents/IT1/plant');
fs.rmSync(tmp, { recursive: true, force: true });
const src = path.join(tmp, 'ui', 'src'), crates = path.join(tmp, 'crates');
fs.mkdirSync(path.join(src, 'shell'), { recursive: true });
fs.mkdirSync(path.join(src, '__tests__'), { recursive: true });
fs.mkdirSync(path.join(crates, 'bs-x', 'src'), { recursive: true });
fs.mkdirSync(path.join(crates, 'bs-x', 'tests'), { recursive: true });
fs.writeFileSync(path.join(src, 'shell', 'Planted.tsx'), `
import { showToast } from '@/state/ui';
const n = 3;
export function Planted() {
  const [x] = useState('');
  setStatus('PLANT status line');
  showToast(\`PLANT toast with \${n} items\`);
  if (!window.confirm('PLANT confirm dialog?')) return null;
  if (import.meta.env.DEV) { showToast('PLANT dev-only toast'); }
  console.log('PLANT console line here');
  if (x) throw new Error('PLANT error text');
  return (
    <div class="panel">
      <h2>PLANT heading</h2>
      <button title="PLANT tooltip" aria-label="PLANT aria label">PLANT button</button>
      <input placeholder="PLANT placeholder" />
      <img alt="PLANT alt text" src="x.png" />
      <Field label="PLANT label prop" tooltip="PLANT tooltip prop" />
      <div class="empty">PLANT empty state</div>
      <p>{n > 1 ? 'PLANT many things' : 'PLANT one thing'}</p>
      <span className="selector-only" />
    </div>
  );
}
export const cmds = [{ id: 'plant.cmd', label: 'PLANT menu item', menuPath: 'File/Plant' }];
export const tip = 'PLANT a sentence that is prose, shown somewhere.';
`);
fs.writeFileSync(path.join(src, 'shell', 'Planted.test.tsx'), `showToast('PLANT inside a test file');`);
fs.writeFileSync(path.join(src, '__tests__', 'a.ts'), `showToast('PLANT inside a tests folder');`);
fs.writeFileSync(path.join(crates, 'bs-x', 'src', 'lib.rs'), `
fn build(n: usize) -> Vec<Diag> {
    // Diag::error(codes::E_COMMENT, "PLANT in a comment", "PLANT in a comment fix")
    let _s = "Diag::error(codes::E_STR, \\"PLANT in a string\\", \\"x\\")";
    vec![Diag::warning(codes::W_PLANT, format!("PLANT diag message {n}"),
        "PLANT diag \
         fix continued"),
        Diag::error(codes::E_RAW, r#"PLANT raw "quoted" message"#, "PLANT raw fix")]
}
#[cfg(test)]
mod tests { fn t() { Diag::error(codes::E_T, "PLANT in cfg test", "PLANT in cfg test fix"); } }
`);
fs.writeFileSync(path.join(crates, 'bs-x', 'tests', 't.rs'), `fn t() { Diag::error(codes::E_X, "PLANT in tests dir", "f"); }`);

const out = path.join(tmp, 'out');
execFileSync('node', [path.join(here, 'inventory.mjs'), '--src', src, '--crates', crates, '--out', out, '--summary', path.join(out, 'summary.md')], { stdio: 'pipe' });
const rows = JSON.parse(fs.readFileSync(path.join(out, 'inventory.json'), 'utf8'));
const want = [
  ['PLANT status line', 'status'], ['PLANT toast with {x} items', 'toast'], ['PLANT confirm dialog?', 'dialog'], ['PLANT error text', 'error'],
  ['PLANT heading', 'heading'], ['PLANT button', 'button'], ['PLANT tooltip', 'tooltip'], ['PLANT aria label', 'aria-label'],
  ['PLANT placeholder', 'placeholder'], ['PLANT alt text', 'alt'], ['PLANT label prop', 'label'], ['PLANT tooltip prop', 'tooltip'],
  ['PLANT empty state', 'empty-state'], ['PLANT many things', 'body'], ['PLANT one thing', 'body'], ['PLANT menu item', 'menu'],
  ['PLANT a sentence that is prose, shown somewhere.', 'prose'],
  ['PLANT diag message {x}', 'diag-message'], ['PLANT diag fix continued', 'diag-fix'],
  ['PLANT raw "quoted" message', 'diag-message'], ['PLANT raw fix', 'diag-fix'],
];
let bad = 0;
for (const [text, surface] of want) {
  const hit = rows.find(r => r.text === text && r.surface === surface);
  console.log((hit ? 'ok   ' : 'MISS ') + surface.padEnd(13) + text);
  if (!hit) bad++;
}
for (const r of rows.filter(r => /PLANT/.test(r.text) && /dev-only|console|comment|string|inside|cfg test|tests dir/.test(r.text))) { console.log('LEAK ' + r.surface + ' ' + r.text); bad++; }
const codes = rows.filter(r => r.side === 'rust').map(r => r.code);
if (!codes.includes('W_PLANT') || !codes.includes('E_RAW')) { console.log('MISS rust codes ' + codes); bad++; }
console.log(bad ? `FAIL: ${bad} problem(s)` : `PASS: ${want.length} surfaces found, exclusions held`);
process.exit(bad ? 1 : 0);
