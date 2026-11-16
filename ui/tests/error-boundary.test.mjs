// Panel error boundary (ui/src/shell/ErrorBoundary.tsx, 0.8.0 UB): a component that throws in its render or in an effect
// shows the panel message with Reload panel, its sibling panel keeps updating, and Reload panel mounts it again.
// Before the boundary a throw left Preact's queues stuck and nothing in the window updated again (beta hunt RS1).
// The .tsx is bundled with vite first (a few seconds). The DOM is a small stand-in, enough for Preact.
// Run: node --test ui/tests/error-boundary.test.mjs
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ui = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---- a minimal DOM: elements, text nodes, attributes, events
class Node {
  constructor(type, name) { this.nodeType = type; this.nodeName = name; this.localName = name.toLowerCase(); this.childNodes = []; this.parentNode = null; this.attributes = {}; this.style = {}; this._ev = {}; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { const p = this.parentNode; if (!p) return null; return p.childNodes[p.childNodes.indexOf(this) + 1] ?? null; }
  insertBefore(n, ref) { if (n.parentNode) n.parentNode.removeChild(n); const i = ref ? this.childNodes.indexOf(ref) : -1; if (i < 0) this.childNodes.push(n); else this.childNodes.splice(i, 0, n); n.parentNode = this; return n; }
  appendChild(n) { return this.insertBefore(n, null); }
  removeChild(n) { const i = this.childNodes.indexOf(n); if (i >= 0) this.childNodes.splice(i, 1); n.parentNode = null; return n; }
  remove() { this.parentNode?.removeChild(this); }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  removeAttribute(k) { delete this.attributes[k]; }
  getAttribute(k) { return this.attributes[k] ?? null; }
  addEventListener(t, f) { this._ev[t.toLowerCase()] = f; }
  removeEventListener(t) { delete this._ev[t.toLowerCase()]; }
  get textContent() { return this.nodeType === 3 ? this.data : this.childNodes.map(c => c.textContent).join(''); }
  find(pred) { if (pred(this)) return this; for (const c of this.childNodes) { const r = c.find(pred); if (r) return r; } return null; }
}
globalThis.document = {
  createElement: n => new Node(1, n.toUpperCase()),
  createElementNS: (_, n) => new Node(1, n),
  createTextNode: t => { const n = new Node(3, '#text'); n.data = String(t); return n; },
};

let P, H, B;
before(async () => {
  const { build } = await import('vite');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bs-boundary-'));
  const entry = path.join(out, 'entry.tsx');
  fs.writeFileSync(entry, [
    "export * as P from 'preact';",
    "export * as H from 'preact/hooks';",
    `export * as B from '${path.join(ui, 'src/shell/ErrorBoundary.tsx').replace(/\\/g, '/')}';`,
  ].join('\n'));
  await build({
    configFile: false, root: ui, logLevel: 'silent', publicDir: false, cacheDir: path.join(out, '.vite'),
    // the entry lives outside ui/: preact resolved from ui/node_modules (the same copy ErrorBoundary.tsx gets)
    resolve: { alias: [{ find: '@', replacement: path.join(ui, 'src') }, { find: /^preact((?:\/hooks)?)$/, replacement: path.join(ui, 'node_modules/preact').split(path.sep).join('/') + '$1' }] },
    ssr: { noExternal: true },
    esbuild: { jsx: 'automatic', jsxImportSource: 'preact' },
    build: { ssr: entry, outDir: path.join(out, 'dist'), emptyOutDir: true, minify: false, rollupOptions: { output: { format: 'es', entryFileNames: '[name].mjs' } } },
  });
  ({ P, H, B } = await import(pathToFileURL(path.join(out, 'dist', 'entry.mjs')).href));
}, { timeout: 120000 });

const wait = (ms = 80) => new Promise(r => setTimeout(r, ms));

test('a panel that throws shows Reload panel, its sibling keeps updating, Reload panel mounts it again', async () => {
  const { h, render } = P;
  let bump = null, mounts = 0;
  // the sibling: a counter driven by state (an update must still go through after the other panel threw)
  function Sibling() {
    const [n, setN] = H.useState(0); bump = () => setN(v => v + 1);
    return h('span', { id: 'sib' }, `n=${n}`);
  }
  function Panel() { H.useEffect(() => { mounts++; }, []); return h('span', { id: 'ok' }, 'panel ok'); }
  const errs = [], sunk = [];
  const ce = console.error; console.error = (...a) => errs.push(a.join(' '));
  B.setPanelErrorSink((p, m) => sunk.push(`${p}: ${m}`));
  const root = document.createElement('div');
  try {
    render(h('div', null,
      h(B.PanelBoundary, { name: 'one', label: 'Panel one', test: true }, h(Panel)),
      h(B.PanelBoundary, { name: 'two', label: 'Panel two', test: true }, h(Sibling))), root);
    await wait();
    assert.ok(root.find(n => n.attributes.id === 'ok'), 'panel one drawn');
    assert.equal(mounts, 1);

    // a throw in the render of panel one
    B.panelThrow.value = 'one';
    await wait();
    const msg = root.find(n => n.attributes['data-panel'] === 'one');
    assert.ok(msg, 'panel one shows the error message');
    assert.match(msg.textContent, /Panel one stopped after an error/);
    assert.match(msg.textContent, /Reload panel/);
    assert.ok(errs.some(e => /\[one\] test error in one \(render\)/.test(e)), 'console.error got it: ' + errs.join(' | '));
    assert.deepEqual(sunk, ['one: test error in one (render)']);
    // the sibling still updates
    bump(); await wait(); bump(); await wait();
    assert.equal(root.find(n => n.attributes.id === 'sib').textContent, 'n=2');

    // Reload panel: the panel is mounted afresh
    B.panelThrow.value = null;
    const btn = msg.find(n => n.localName === 'button');
    btn._ev.click.call(btn, { type: btn._ev.Click ? 'Click' : 'click', currentTarget: btn, target: btn });
    await wait();
    assert.ok(root.find(n => n.attributes.id === 'ok'), 'panel one back after Reload panel');
    assert.equal(mounts, 2);

    // a throw in an effect of panel two (what WaveView's paint effect did): the boundary takes it, panel one keeps working
    B.panelThrow.value = 'two:effect';
    await wait(150);
    assert.ok(root.find(n => n.attributes['data-panel'] === 'two'), 'panel two shows the error message after an effect threw');
    assert.ok(root.find(n => n.attributes.id === 'ok'), 'panel one still drawn');
    B.panelThrow.value = null;
    await wait();
    assert.ok(root.find(n => n.attributes.id === 'ok'), 'panel one still drawn after the next update');
  } finally { console.error = ce; B.setPanelErrorSink(null); render(null, root); }
});
